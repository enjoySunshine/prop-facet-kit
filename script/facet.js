"use strict";

const { primitives, modifiers, measurements, geometries, booleans } = require("../packages/modeling");

function show(name, geometry) {
  const solid = modifiers.generalize({ simplify: true }, geometry);
  const faces = geometries.geom3.toPolygons(solid).length;
  const volume = measurements.measureVolume(solid);
  const box = measurements.measureBoundingBox(solid);
  console.log(name, faces, volume, JSON.stringify(box));
}

const block = primitives.cuboid({ size: [4, 2, 1] });
const stone = primitives.sphere({ radius: 2, segments: 24 });
const pillar = primitives.cylinder({ height: 2, radius: 2, segments: 32 });

show("方料", block);
show("圆石", stone);
show("柱子", pillar);
