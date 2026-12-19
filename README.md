# Golden Field 3D — tractor farming game (Android-ready)

Vite + Three.js + Capacitor. GLB models live in `public/models/`.

## Run it
```
npm install
npm run dev      # then open the printed URL
npm run build    # production build in dist/
```

## Get the APK (GitHub Actions)
1. Unzip. Upload the *contents* to a new GitHub repo so `package.json` and the hidden `.github/` folder are at the repo root.
2. Push to `main`, or run **Actions → Build Android APK → Run workflow**.
3. When green, open **Releases** on your phone, download `GoldenField-debug.apk`, allow "install unknown apps".

The APK runs landscape, fully immersive, and hides the status/navigation bars.

## Controls
- Hold **THROTTLE** to drive, **BRAKE** to stop, drag the **STEER** wheel to turn.
- **GEAR** cycles D → N → R. Direction changes need the tractor to be nearly stopped.
- **PLOUGH** cycles the implement on the hitch: plough → seed drill → harvester. Only the
  implements you own come up in the cycle; the rest are bought at the barn.
- Implements work at any speed above walking pace; there is no upper limit to hit.
- Drive to the barn and a **SHOP** button appears. Equipment is sold there and nowhere
  else.
- **📷** switches between the chase camera and the cabin view.
- **🔊** mutes the engine. **⛶** goes fullscreen in a browser. **Ⅱ** pauses.
- Missions: orange ring = fuel pump, blue ring = barn delivery. The compass under the
  top bar points at the active mission's marker.

## What this revision changed

### Broken things that were fixed
- **Shadows never rendered.** The directional light's shadow camera had its bounds
  changed but `updateProjectionMatrix()` was never called, so it kept the default
  ±5 m frustum and no shadow in the scene ever landed. The frustum is now ±62 m,
  2048², re-centred on the tractor every frame.
- **The cab view was the black screen.** The cockpit GLB was positioned so the
  driver's eye sat 4 units *behind the seat back* and 0.8 units above the floor,
  which put the camera inside the seat and the dashboard. The eye is now derived
  from the model's own parts (0.74 m behind the steering wheel, 0.53 m above its
  hub) and mapped onto the tractor's cab, with a small cabin fill light.
- **Every imported model rendered as dark metal.** The GLB files declare no
  materials, so three.js fell back to `metalness: 1`, which reads as near-black.
  Imported materials are now `metalness 0.1`, `roughness 0.7-0.9`.
- **The field was a flat tan slab that already looked ploughed.** The supplied soil
  node is a perfectly flat plane, so the ploughed-furrow stamps had nothing to
  contrast with. It is replaced by a generated golden-stubble surface; furrows now
  read as dark soil against it.
- **The tractor started off the field**, five metres west of the soil, floating on
  the fallback green plane. It now starts on the field facing up it.
- **550-570 meshes per model, 668 draw calls per frame.** Static geometry is merged
  per material and vertex layout at load: 41-54 draw calls now, and the four wheels
  stay separate so they can spin and steer.
- **The camera flew in from the world origin on the first frame.** It now snaps to
  its resting pose.
- **HUD overlapped itself** (the status line sat on top of the view label) and the
  status line never went away. It is now a toast, and speed/diesel/plough sit in
  one panel.
- Delivery missions required gear N; they now complete at walking pace in any gear.

### Added
- A real four-furrow plough on the rear hitch that swings down when you press
  PLOUGH and tilts up when it is raised.
- Dust thrown up by the plough and by the wheels, one draw call.
- Gradient sky with a sun disc and drifting clouds, plus grass and stubble textures
  generated on the device (no image files, works offline in the APK).
- Synthesised diesel engine, plough rumble and tyre noise through the Web Audio
  API (no audio files), with a mute toggle.
- A loading screen with progress, so a slow phone never shows a blank frame.
- A compass with distance to the active mission marker.
- Adaptive resolution: if the frame rate drops below 32 fps the render scale is
  reduced once.

## This stage: contracts, ploughed percentage, dusk, trailer

- **Ploughing actually credits now.** The furrow anchor was being reset every
  frame, so a single frame's travel (4-13 cm) never passed the 15 cm minimum
  segment and nothing was ever credited at 60 fps. It only appeared to work in
  the slow software-rendered test. The anchor now advances only once the plough
  has moved 35 cm, which credits at any frame rate.
- **Missions verified end to end**, not by reading code: Fuel Up accepted in the
  panel, refuelled at the pump (+$350), Farm Delivery accepted and completed at
  the barn (+$1,200), both marked completed and still completed after a reload,
  with the cash total preserved.
- **PLOUGHED readout** on the HUD: the share of the field cultivated, from the
  same swept-corridor cell accounting the contracts use, and it persists.
- **Dusk with working headlights.** The sun drops onto the horizon, the sky runs
  deep blue to orange, haze thickens, shadows lengthen, and two spot lamps on the
  tractor's own lamp housings light the ground ahead. The ☀/🌙 button switches
  back to daylight; the choice is remembered.
- **Trailer sell loop.** A grain trailer is parked at the west edge of the field.
  Drive up to it and buy it for $8,000, plough to fill it (6 m³), then tip it at
  the barn for $320 a cubic metre. It trails behind the drawbar with a lagging
  heading, and the chase camera pulls back while it is hitched.
- **Fixed:** the asset loader lost an element when the cockpit model was dropped,
  so the farmstead was being used as the field and the whole field rendered as
  bare grass.

## This stage: the farming cycle

- The rear hitch now cycles three implements with the button under CLUTCH/REV:
  PLOUGH, SEED and HARVEST. Each has its own model (four-furrow plough, 9-coulter
  seed drill with a hopper, wide header with a spinning reel).
- Plough turns stubble into furrows, SEED sows ploughed cells, the crop grows over
  about 85 seconds from sprout to ripe (one InstancedMesh, green to gold), and
  HARVEST takes ripe cells and fills the trailer with grain.
- Sell at the barn as before. Ploughing also still fills the trailer slowly, so an
  early load is possible before the crop is ready.
- Crop state, trailer load and ploughing all save and restore.

## This stage: the day cycle, a thicker crop, and the barn shop

**Day cycle.** The clock runs 0→1 from dawn through midday, dusk and night and back to
dawn, one full day every five minutes of play. Everything interpolates between seven
keyframes, so the sun's azimuth and elevation actually sweep across the field and the
shadows move with it: sky gradient, sun colour and strength, hemisphere light, fog
colour and distance, cloud tint, exposure. The headlights fade in as the sun drops and
are the only real light at night. The sun/moon button now shows the current phase and
jumps to the next one, so dusk and night are one tap away instead of a five minute wait.
The time of day saves with the rest of the game.

**Crop.** Three crossed quads per cell, wider than the cell, so a ripe field closes up
into a crop instead of scattered sheaves. The per-instance colour is now a tint on the
wheat texture rather than a second coat of paint, so ripe stalks stay gold and sprouts
go green.

**Barn shop.** Equipment is bought at the barn, not from a button in the middle of a
field. Drive into the barn yard and the action button reads SHOP; it does not appear
anywhere else. The panel lists the four-furrow plough (owned from the start), the seed
drill ($2,600), the harvester header ($4,200) and the grain trailer ($8,000), with what
you own marked and anything you cannot afford greyed out. Buying the trailer hitches it
on the spot. Ownership and cash save.

## This stage: weather

Three states, picked on their own every 50-95 seconds of play and blended over about
two seconds so a change rolls in rather than switching: **clear**, **rain** and a
**dry spell**. The badge next to the cash shows which one is running.

- **Rain** drops 2,400 falling streaks around the camera, pulls the sky, sun and fog
  toward overcast, closes the fog in, and darkens the ground: the grass and the field
  stubble lose about half their brightness and drop their roughness so they read wet.
  Grip drops to 58%: slower pull away, longer braking, a lower top speed. Dust stops.
- **Dry spell** warms the light, opens the fog out, thins the clouds, and ripens the
  crop about 1.85x faster.
- Rain slows growth to about half.

## This stage: the farmyard, upgrades, goals, ambient sound, a second field, photo mode

**The yard.** The barn now has a gravel apron, an open machinery shed with a concrete
floor, a green diesel tank on legs with a pump and hose, a painted "GOLDEN FIELD / FARM
SHOP" board facing the approach, hay bales, a tyre stack, pallets and a spare plough on
blocks. Everything is modelled from primitives and merged, so the whole yard is about
ten extra draw calls.

**Upgrades.** The barn shop has a second section selling one step of each: a wider
plough ($6,000), a wider seed drill ($5,000), a bigger header ($9,000) and a high-sided
trailer that doubles capacity to 12 m³ ($7,000). Buying one stretches the implement
model to its new working width and widens the band it actually covers, so the wider
plough really does cut 3.9 m instead of 2.4 m. You cannot buy an upgrade for something
you do not own.

**First-run goals.** A three-step chain in the HUD, one at a time: plough 40 cells, buy
the seed drill, get grain into the trailer. Each pays a small bonus and advances the
chip. The chain position saves.

**Ambient sound.** All synthesised, still no audio files: birds at dawn and morning
(short swept sine chirps at random intervals), crickets at night (a gated 4.4 kHz pulse
train), rain hiss that follows the weather, and a low wind bed. The engine note also
lifts when an implement is working, not just when the throttle is down.

**A second field.** A clay field north of the yard, 56 m away, with its own darker red
soil and a worn dirt track leading to it from the home field. Both fields work the same
way: plough, sow, grow, harvest. The ploughed percentage covers both.

**Photo mode.** The ◉ button detaches the camera: drag to look, pinch or +/− to zoom,
CAPTURE takes a PNG of the render with no HUD on it and saves it to downloads. Driving
is suspended while you frame the shot.

## Verification
Checked in headless Chrome at an 844×390 phone viewport (landscape, touch
emulation, software WebGL): models load, the game starts, real touch events steer
(-0.69 input, centred on release), the throttle holds, the plough lowers to 0.60 m
and stamps furrows, the camera switches to the cabin view, missions open, no
console errors. Draw calls 41-54, ~52k triangles.

Not verified: frame rate on a real Android GPU (software rendering here runs at
1.5-3 fps, which says nothing about a phone), the APK build itself, and whether the
cab view needs a small eye-height tweak on a specific phone. `EYE_LOCAL` in
`src/demo.js` is the one number to tune.

## This stage: weather

Three states, picked on their own every 50-95 seconds of play and blended over about
two seconds so a change rolls in rather than switching: **clear**, **rain** and a
**dry spell**. The badge next to the cash shows which one is running.

- **Rain** drops 2,400 falling streaks around the camera, pulls the sky, sun and fog
  toward overcast, closes the fog in, and darkens the ground: the grass and the field
  stubble lose about half their brightness and drop their roughness so they read wet.
  Grip drops to 58%: slower pull away, longer braking, a lower top speed. Dust stops.
- **Dry spell** warms the light, opens the fog out, thins the clouds, and ripens the
  crop about 1.85x faster.
- Rain slows growth to about half.

## This stage: the farmyard, upgrades, goals, ambient sound, a second field, photo mode

**The yard.** The barn now has a gravel apron, an open machinery shed with a concrete
floor, a green diesel tank on legs with a pump and hose, a painted "GOLDEN FIELD / FARM
SHOP" board facing the approach, hay bales, a tyre stack, pallets and a spare plough on
blocks. Everything is modelled from primitives and merged, so the whole yard is about
ten extra draw calls.

**Upgrades.** The barn shop has a second section selling one step of each: a wider
plough ($6,000), a wider seed drill ($5,000), a bigger header ($9,000) and a high-sided
trailer that doubles capacity to 12 m³ ($7,000). Buying one stretches the implement
model to its new working width and widens the band it actually covers, so the wider
plough really does cut 3.9 m instead of 2.4 m. You cannot buy an upgrade for something
you do not own.

**First-run goals.** A three-step chain in the HUD, one at a time: plough 40 cells, buy
the seed drill, get grain into the trailer. Each pays a small bonus and advances the
chip. The chain position saves.

**Ambient sound.** All synthesised, still no audio files: birds at dawn and morning
(short swept sine chirps at random intervals), crickets at night (a gated 4.4 kHz pulse
train), rain hiss that follows the weather, and a low wind bed. The engine note also
lifts when an implement is working, not just when the throttle is down.

**A second field.** A clay field north of the yard, 56 m away, with its own darker red
soil and a worn dirt track leading to it from the home field. Both fields work the same
way: plough, sow, grow, harvest. The ploughed percentage covers both.

**Photo mode.** The ◉ button detaches the camera: drag to look, pinch or +/− to zoom,
CAPTURE takes a PNG of the render with no HUD on it and saves it to downloads. Driving
is suspended while you frame the shot.

## Verification of this stage

- Shop: at the field the action button is hidden; 25 m from the barn it is hidden; at
  13.7 m it reads SHOP. Tapping it opens the panel with the tractor stopped (speed 0).
  Buying the three items took cash 25,680 → 10,880 with the right deductions, and the
  implement cycle then ran plough -> seed -> harvest -> plough. After a reload the
  ownership and cash were still there.
- Harvest: 425 ripe cells down to 403 over a 20 m pass, trailer load 0 -> 0.057 m3.
- Day cycle: the clock advances 1/300 of a day per simulated second; measured as
  4 frames x 0.05 s -> 0.00067 of a day, exactly as designed.

## This stage: the farmyard, upgrades, goals, ambient sound, a second field, photo mode

**The yard.** The barn now has a gravel apron, an open machinery shed with a concrete
floor, a green diesel tank on legs with a pump and hose, a painted "GOLDEN FIELD / FARM
SHOP" board facing the approach, hay bales, a tyre stack, pallets and a spare plough on
blocks. Everything is modelled from primitives and merged, so the whole yard is about
ten extra draw calls.

**Upgrades.** The barn shop has a second section selling one step of each: a wider
plough ($6,000), a wider seed drill ($5,000), a bigger header ($9,000) and a high-sided
trailer that doubles capacity to 12 m³ ($7,000). Buying one stretches the implement
model to its new working width and widens the band it actually covers, so the wider
plough really does cut 3.9 m instead of 2.4 m. You cannot buy an upgrade for something
you do not own.

**First-run goals.** A three-step chain in the HUD, one at a time: plough 40 cells, buy
the seed drill, get grain into the trailer. Each pays a small bonus and advances the
chip. The chain position saves.

**Ambient sound.** All synthesised, still no audio files: birds at dawn and morning
(short swept sine chirps at random intervals), crickets at night (a gated 4.4 kHz pulse
train), rain hiss that follows the weather, and a low wind bed. The engine note also
lifts when an implement is working, not just when the throttle is down.

**A second field.** A clay field north of the yard, 56 m away, with its own darker red
soil and a worn dirt track leading to it from the home field. Both fields work the same
way: plough, sow, grow, harvest. The ploughed percentage covers both.

**Photo mode.** The ◉ button detaches the camera: drag to look, pinch or +/− to zoom,
CAPTURE takes a PNG of the render with no HUD on it and saves it to downloads. Driving
is suspended while you frame the shot.

## Verification of weather

- Same 6 s of throttle from a standing start: 5.74 km/h in the clear, 3.33 km/h in the
  rain (58%, which is the grip factor exactly).
- Braking from 3 m/s for 4 s: stopped in the clear, still rolling at 0.5 m/s in the rain.
- Crop growth over the same window: 0.32x in rain, 1.85x in a dry spell, against clear.
- Rain on: sun intensity 3.87 to 1.74, fog far 427 m to 235 m, grass tint 1.00 to 0.55.

## Verification of the final stage

- Yard, shed, tank, sign, bales, spare plough and gravel apron all present; draw calls
  86 with everything loaded.
- Upgrades: the shop shows four upgrade rows; buying the seed drill advanced goal 2 and
  took cash 26,080 to 23,980 ($2,600 spent, $500 goal bonus).
- Goals: first plough pass hit 42 cells, completed goal 1, paid $400, chip moved to
  GOAL 2/3 with its hint.
- Second field: driving into the clay field reports field id "clay"; a plough pass there
  added 50 cells, so the cell bookkeeping works across both fields.
- Ambient: after one touch the engine context is running and the ambient layer built.
- Photo mode: HUD hidden, free camera framing works, capture returns without error.

## Notes
- `plowed_farm_field_replica.glb` is kept in `public/models/` but not loaded at runtime.
- Progress (cash, fuel, furrows, missions) saves to device storage. Clear the app's
  storage in Android settings to reset.
- `window.__GF` exposes live scene state for debugging on a device.
