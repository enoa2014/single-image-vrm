**English** | [简体中文](README.zh-CN.md)

# Single-Image VRM

Turn a single 2D background image into a real-time, walkable 3D WebGL scene with a controllable **VRM** avatar — using Three.js, invisible proxy geometry / **MoGe-2** monocular depth meshes, A* grid pathfinding, and dynamic shadow/occlusion alignment.

**Live Interactive Demo:**
- **MoGe-2 Auto-Calibrated Depth Scene (default):** [https://enoa2014.github.io/single-image-vrm/](https://enoa2014.github.io/single-image-vrm/)
- **Hand-Calibrated Proxy Geometry Scene:** [https://enoa2014.github.io/single-image-vrm/?scene=hand](https://enoa2014.github.io/single-image-vrm/?scene=hand)

| Live 3D VRM Avatar in Single 2D Image | MoGe-2 Depth Mesh, Walkable Mask & Seat Ledges (`G`) |
|---|---|
| ![Single-Image VRM Live Demo](docs/preview-demo.jpg) | ![MoGe-2 Depth Mesh Overlay](docs/preview-depth-mesh.jpg) |

Inspired by [@de_nier_ai's single-image 3D classroom demo](https://x.com/de_nier_ai/status/2107115975850274961).

## Highlights

- **Zero-Parallax 2D/3D Alignment (`src/calib.js`, `src/view.js`):** Solves camera intrinsics (principal-point shift + focal length) so vertical lines stay vertical, and implements camera follow/zoom via `camera.setViewOffset` cropped synchronously with the 2D backdrop.
- **Automated Single-Image → 3D Scene Pipeline (`tools/moge_scene.py`, `src/depthScene.js`):** Uses Microsoft [MoGe-2](https://github.com/microsoft/MoGe) (`Ruicheng/moge-2-vitl-normal`) to estimate metric 3D point clouds from a single image, fits the ground plane with RANSAC, extracts walkable navgrids & sittable ledges (0.3–0.7 m), and exports a compact binary `geometry.bin` (float16 depth + uint8 semantic class) rendered in WebGL as a depth-discontinuity-split occlusion & shadow mesh.
- **A* Pathfinding & Sittable Interactions (`src/nav.js`, `src/character.js`):** 0.1 m occupancy grid with character-radius inflation, A* routing with line-of-sight smoothing, wall-sliding keyboard controls, and automatic bench approach/sit alignment.
- **Zero-Foot-Slide VRM Retargeting (`src/retarget.js`):** Retargets Quaternius Rigify clips onto `@pixiv/three-vrm` humanoid bones with hip-height stride scaling so walk/run blends stay grounded.
- **Image-Aware Lighting (`src/lighting.js`):** Day/dusk directional presets plus real-time ground-pixel luminance sampling so the 3D avatar naturally dims when stepping into painted shadows.

## Controls

| Input | Action |
|---|---|
| `WASD` / Arrow keys | Walk (hold `Shift` to run) |
| Click ground | A* pathfind and walk to point |
| Click planter / tree base | Walk over and sit down |
| `E` / `Space` | Sit down / stand up near a ledge |
| `T` | Toggle Day / Dusk lighting & backdrop |
| `C` | Toggle Follow Camera / Fixed Camera |
| `P` | Toggle half-res pixelation pass |
| `G` | Show debug proxy / depth mesh, walkable mask, seat markers, and horizon |
| `H` | Toggle HUD |

## Auto-Calibration Benchmark (MoGe-2 vs. Manual)

Evaluated via `tools/moge_probe.py` on the courtyard scene (`yard_day.jpg`, 1376×768, `--cam-height 1.5`):

| Metric | Manual Calibration | MoGe-2 Auto (`tools/moge_scene.py`) | Delta |
|---|---|---|---|
| Focal length | `1800 px` | `1761 px` | `~2%` |
| Horizon Y | `448 px` | `458 px` | `+10 px` |
| Object scale (post cam-height norm) | Reference | Within `±10%` | `≤10%` |
| Walkable grid overlap (IoU) | Reference | `0.75` | — |

## Quick Start

```bash
npm install
npm run dev        # http://127.0.0.1:5180
npm run build      # outputs static bundle to dist/
```

Switch modes via query string or the top-left HUD:
- `/?scene=yard` — MoGe-2 auto-calibrated depth-mesh scene pack (`public/assets/scenes/yard/`)
- `/?scene=hand` — Hand-measured proxy geometry scene (`src/layout.js`, `src/proxies.js`)

### Generate a Scene Pack from Your Own Image (Optional)

```bash
# Pinned to the MoGe-2 commit (runs on macOS MPS / CUDA / CPU)
uv tool install --python 3.12 "moge @ git+https://github.com/microsoft/MoGe.git@07444410f1e3"

# Build a web-ready scene pack (scene.json + geometry.bin + walk.png + backdrops)
PYTORCH_ENABLE_MPS_FALLBACK=1 ~/.local/share/uv/tools/moge/bin/python tools/moge_scene.py \
    yard public/assets/bg/yard_day.jpg --extra dusk=public/assets/bg/yard_dusk.jpg \
    --cam-height 1.5 --title "Courtyard (Auto)"
```

## Project Structure

```text
src/
  main.js          App entry, scene loader, render loop
  calib.js         Camera intrinsics & principal-point offset projection
  view.js          2D backdrop & setViewOffset zero-parallax camera rig
  depthScene.js    MoGe-2 scene pack loader & depth-mesh occlusion/shadow builder
  layout.js        Hand-calibrated proxy dimensions & seat geometry
  proxies.js       Depth-only occluders, ShadowMaterial receivers, debug wireframes
  nav.js           0.1 m occupancy grid, A* pathfinding, path smoothing
  character.js     VRM loader, locomotion state machine, sit alignment
  retarget.js      Quaternius Rigify → VRM normalized bone retargeting
  lighting.js      Day/dusk rigs + backdrop pixel-luminance shadow sampling
tools/
  moge_scene.py    Single-image MoGe-2 → web scene pack compiler
  moge_probe.py    Quantitative benchmark against manual calibration
public/assets/
  scenes/yard/     Pre-compiled MoGe-2 scene pack (scene.json, geometry.bin, walk.png)
  vrm/             VRM 1.0 sample avatar
  anim/            Quaternius Universal Animation Library (CC0)
```

## Assets & Licenses

| Component | Source | License |
|---|---|---|
| Source code | Original implementation in this repository | [MIT License](LICENSE) |
| Avatar (`pixiv_girl.vrm`) | [VRM1_Constraint_Twist_Sample](https://github.com/vrm-c/vrm-specification/tree/master/samples/VRM1_Constraint_Twist_Sample) (© 2022 pixiv Inc.) | [VRM Public License 1.0](https://vrm.dev/licenses/1.0/) |
| Animations (`ual_standard.glb`) | [Quaternius Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html) | CC0 1.0 |
| Backdrops (`yard_day.jpg`, `yard_dusk.jpg`) | Author's original pixel-art courtyard scene | Included for this prototype |
