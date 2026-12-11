import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAngle,
  normalizeCompass,
  bearing,
  distanceMeters,
  headingToYaw,
  yawToHeading,
} from '../src/utils/geo.ts';

test('normalizeAngle maps degrees into [-180, 180)', () => {
  assert.equal(normalizeAngle(0), 0);
  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(-360), 0);
  assert.equal(normalizeAngle(90), 90);
  assert.equal(normalizeAngle(270), -90);
  assert.equal(normalizeAngle(-90), -90);
  assert.equal(normalizeAngle(540), -180);
  assert.equal(normalizeAngle(-181), 179);
  assert.equal(normalizeAngle(181), -179);
});

test('headingToYaw and yawToHeading form exact inverses and match clockwise rotation', () => {
  // Image centre faces East (90°). Looking South (180°) requires turning right (+90°).
  assert.equal(headingToYaw(180, 90), 90);
  // Looking North (0°) requires turning left (-90°).
  assert.equal(headingToYaw(0, 90), -90);
  // Looking West (270°) is directly behind (-180°).
  assert.equal(headingToYaw(270, 90), -180);

  // Increasing world heading clockwise increases yaw positively (turning right in PSV).
  assert.ok(headingToYaw(120, 90) > headingToYaw(100, 90));

  // Round-trip consistency across all compass/heading pairs
  for (let compass = 0; compass < 360; compass += 15) {
    for (let heading = 0; heading < 360; heading += 15) {
      const yaw = headingToYaw(heading, compass);
      assert.ok(yaw >= -180 && yaw < 180);
      const recovered = yawToHeading(yaw, compass);
      assert.ok(Math.abs(normalizeAngle(recovered - heading)) < 1e-9);
    }
  }
});

test('preserving player heading across panos with different compass angles', () => {
  // Pano A centre faces North (10°), player looks East (heading = 90° -> yaw = +80°).
  const currentHeading = yawToHeading(80, 10);
  assert.equal(currentHeading, 90);

  // Move to Pano B whose centre faces South-East (140°).
  // Player must turn left (-50°) from Pano B's centre to stay looking East (90°).
  const nextYaw = headingToYaw(currentHeading, 140);
  assert.equal(nextYaw, -50);
  assert.equal(yawToHeading(nextYaw, 140), 90);
});

test('bearing computes cardinal and intercardinal compass directions', () => {
  assert.ok(Math.abs(bearing(0, 0, 0.001, 0) - 0) < 0.01); // North
  assert.ok(Math.abs(bearing(0, 0, 0, 0.001) - 90) < 0.01); // East
  assert.ok(Math.abs(bearing(0, 0, -0.001, 0) - 180) < 0.01); // South
  assert.ok(Math.abs(bearing(0, 0, 0, -0.001) - 270) < 0.01); // West
  assert.equal(normalizeCompass(360), 0);
});

test('distanceMeters matches known Haversine distances', () => {
  assert.equal(distanceMeters(35.68, 139.76, 35.68, 139.76), 0);
  // ~111.195 m per 0.001 deg latitude
  const dLat = distanceMeters(0, 0, 0.001, 0);
  assert.ok(dLat > 110 && dLat < 112.5, `Expected ~111.2m, got ${dLat}`);
  // ~10m step northward
  const d10 = distanceMeters(51.5, -0.1, 51.5 + 10 / 111320, -0.1);
  assert.ok(d10 > 9.5 && d10 < 10.5, `Expected ~10m, got ${d10}`);
});
